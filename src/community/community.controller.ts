import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  Req,
  ParseIntPipe,
  DefaultValuePipe,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { Request } from 'express';
import { CommunityService } from './community.service';
import { CreatePostDto } from './dto/create-post.dto';
import { CreateCommentDto } from './dto/create-comment.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { User } from '../auth/entities/user.entity';

interface AuthRequest extends Request {
  user: User;
}

@Controller('community')
export class CommunityController {
  constructor(private readonly communityService: CommunityService) {}

  // GET /api/community/posts — 목록 (public)
  @Get('posts')
  findAllPosts(
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('limit', new DefaultValuePipe(10), ParseIntPipe) limit: number,
    @Query('category') category?: string,
  ) {
    return this.communityService.findAllPosts(page, limit, category);
  }

  // GET /api/community/posts/:id — 상세 (public)
  @Get('posts/:id')
  findOnePost(@Param('id') id: string) {
    return this.communityService.findOnePost(id);
  }

  // POST /api/community/posts — 작성 (auth)
  @UseGuards(JwtAuthGuard)
  @Post('posts')
  createPost(@Req() req: AuthRequest, @Body() dto: CreatePostDto) {
    const userId = req.user.id;
    const authorName = req.user.email;
    return this.communityService.createPost(userId, authorName, dto);
  }

  // PATCH /api/community/posts/:id — 수정 (auth, 본인만)
  @UseGuards(JwtAuthGuard)
  @Patch('posts/:id')
  updatePost(
    @Param('id') postId: string,
    @Req() req: AuthRequest,
    @Body() dto: Partial<CreatePostDto>,
  ) {
    return this.communityService.updatePost(postId, req.user.id, dto);
  }

  // DELETE /api/community/posts/:id — 삭제 (auth, 본인만)
  @UseGuards(JwtAuthGuard)
  @Delete('posts/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deletePost(@Param('id') postId: string, @Req() req: AuthRequest) {
    await this.communityService.deletePost(postId, req.user.id);
  }

  // POST /api/community/posts/:id/comments — 댓글 작성 (auth)
  @UseGuards(JwtAuthGuard)
  @Post('posts/:id/comments')
  createComment(
    @Param('id') postId: string,
    @Req() req: AuthRequest,
    @Body() dto: CreateCommentDto,
  ) {
    const userId = req.user.id;
    const authorName = req.user.email;
    return this.communityService.createComment(postId, userId, authorName, dto);
  }

  // DELETE /api/community/comments/:id — 댓글 삭제 (auth, 본인만)
  @UseGuards(JwtAuthGuard)
  @Delete('comments/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteComment(@Param('id') commentId: string, @Req() req: AuthRequest) {
    await this.communityService.deleteComment(commentId, req.user.id);
  }

  // PATCH /api/community/posts/:id/like — 좋아요 (auth)
  @UseGuards(JwtAuthGuard)
  @Patch('posts/:id/like')
  likePost(@Param('id') postId: string) {
    return this.communityService.likePost(postId);
  }
}
