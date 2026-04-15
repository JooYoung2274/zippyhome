import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  UnauthorizedException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Post } from './entities/post.entity';
import { Comment } from './entities/comment.entity';
import { User } from '../auth/entities/user.entity';
import { CreatePostDto } from './dto/create-post.dto';
import { CreateCommentDto } from './dto/create-comment.dto';

@Injectable()
export class CommunityService {
  private readonly logger = new Logger(CommunityService.name);

  constructor(
    @InjectRepository(Post)
    private readonly postRepo: Repository<Post>,
    @InjectRepository(Comment)
    private readonly commentRepo: Repository<Comment>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
  ) {}

  private async checkBlacklist(userId: string): Promise<void> {
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (user?.isBlacklisted) {
      throw new UnauthorizedException('블랙리스트 처리된 계정입니다.');
    }
  }

  async findAllPosts(
    page: number,
    limit: number,
    category?: string,
  ): Promise<{ items: Post[]; total: number; page: number; limit: number; totalPages: number }> {
    const qb = this.postRepo.createQueryBuilder('post').orderBy('post.createdAt', 'DESC');

    if (category) {
      qb.where('post.category = :category', { category });
    }

    const [items, total] = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    const totalPages = Math.ceil(total / limit);

    this.logger.log(`findAllPosts: page=${page}, limit=${limit}, category=${category}, total=${total}`);
    return { items, total, page, limit, totalPages };
  }

  async findOnePost(id: string): Promise<Post> {
    const post = await this.postRepo.findOne({
      where: { id },
      relations: ['comments'],
    });

    if (!post) {
      throw new NotFoundException(`Post ${id} not found`);
    }

    await this.postRepo.increment({ id }, 'views', 1);
    post.views += 1;

    this.logger.log(`findOnePost: id=${id}, views=${post.views}`);
    return post;
  }

  async createPost(userId: string, authorName: string, dto: CreatePostDto): Promise<Post> {
    await this.checkBlacklist(userId);

    const post = this.postRepo.create({
      title: dto.title,
      content: dto.content,
      category: dto.category ?? null,
      authorId: userId,
      authorName,
    });

    const saved = await this.postRepo.save(post);
    this.logger.log(`createPost: id=${saved.id}, authorId=${userId}`);
    return saved;
  }

  async updatePost(
    postId: string,
    userId: string,
    dto: Partial<CreatePostDto>,
  ): Promise<Post> {
    const post = await this.postRepo.findOne({ where: { id: postId } });
    if (!post) throw new NotFoundException(`Post ${postId} not found`);
    if (post.authorId !== userId) throw new ForbiddenException('Not the author');

    Object.assign(post, {
      ...(dto.title !== undefined && { title: dto.title }),
      ...(dto.content !== undefined && { content: dto.content }),
      ...(dto.category !== undefined && { category: dto.category }),
    });

    const saved = await this.postRepo.save(post);
    this.logger.log(`updatePost: id=${postId}, userId=${userId}`);
    return saved;
  }

  async deletePost(postId: string, userId: string): Promise<void> {
    const post = await this.postRepo.findOne({ where: { id: postId } });
    if (!post) throw new NotFoundException(`Post ${postId} not found`);
    if (post.authorId !== userId) throw new ForbiddenException('Not the author');

    await this.postRepo.remove(post);
    this.logger.log(`deletePost: id=${postId}, userId=${userId}`);
  }

  async createComment(
    postId: string,
    userId: string,
    authorName: string,
    dto: CreateCommentDto,
  ): Promise<Comment> {
    await this.checkBlacklist(userId);

    const post = await this.postRepo.findOne({ where: { id: postId } });
    if (!post) throw new NotFoundException(`Post ${postId} not found`);

    const comment = this.commentRepo.create({
      postId,
      content: dto.content,
      authorId: userId,
      authorName,
    });

    const saved = await this.commentRepo.save(comment);
    await this.postRepo.increment({ id: postId }, 'commentCount', 1);

    this.logger.log(`createComment: postId=${postId}, commentId=${saved.id}, userId=${userId}`);
    return saved;
  }

  async deleteComment(commentId: string, userId: string): Promise<void> {
    const comment = await this.commentRepo.findOne({ where: { id: commentId } });
    if (!comment) throw new NotFoundException(`Comment ${commentId} not found`);
    if (comment.authorId !== userId) throw new ForbiddenException('Not the author');

    const postId = comment.postId;
    await this.commentRepo.remove(comment);
    await this.postRepo.decrement({ id: postId }, 'commentCount', 1);

    this.logger.log(`deleteComment: commentId=${commentId}, userId=${userId}`);
  }

  async likePost(postId: string): Promise<{ likeCount: number }> {
    const post = await this.postRepo.findOne({ where: { id: postId } });
    if (!post) throw new NotFoundException(`Post ${postId} not found`);

    await this.postRepo.increment({ id: postId }, 'likeCount', 1);
    const newLikeCount = post.likeCount + 1;

    this.logger.log(`likePost: postId=${postId}, likeCount=${newLikeCount}`);
    return { likeCount: newLikeCount };
  }
}
